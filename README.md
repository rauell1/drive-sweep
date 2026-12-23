# DriveSweep

**Free up disk space safely on Windows.** DriveSweep scans your PC for temporary files, leftover app caches, browser caches, and oversized old files, then lets you review everything in plain visual charts before moving anything to the Recycle Bin.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/quick-clean-light.png">
    <img src="docs/images/quick-clean-dark.png" alt="DriveSweep Quick Clean listing temporary files and app caches by category, each rated Safe or Review, with 13.24 GB selected" width="900">
  </picture>
</p>

<details>
<summary><strong>See it in action</strong> (more screenshots)</summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/disk-map-light.png">
    <img src="docs/images/disk-map-dark.png" alt="Overview page: storage by category and a zoomable map of everything on a drive" width="880">
  </picture>
</p>
<p align="center">
  <img src="docs/images/confirm-dark.png" alt="Review panel listing every selected item and its size, with Recycle Bin or Delete Forever, before anything is removed" width="880">
</p>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/system-ram-light.png">
    <img src="docs/images/system-ram-dark.png" alt="System and RAM page: memory split into in use, cached and free, a plain verdict, and the apps using the most memory" width="880">
  </picture>
</p>

</details>

<sub>Screenshots use sample data on a demo PC.</sub>

- **Works on any Windows PC:** Automatically finds Windows temporary files, Windows Update leftovers, Microsoft Store app caches, browser caches (Edge, Chrome, Firefox, Brave, Opera), everyday app caches (Teams, Discord, Spotify, Slack, Zoom, Steam, Epic Games, Office), and any installed desktop app caches on your computer. Optional coding and AI caches are also detected automatically only if you use those tools.
- **Designed for safety:** Personal folders (`Downloads`, `OneDrive`, `Documents`, `Pictures`, `Videos`, `Music`, `Desktop`) are never auto-selected by Quick Clean. Use **Bloat & Large Files** to inspect big files, folders and leftover bloat across `Downloads`, user spaces and all drives; every item stays unchecked until you select it. Windows system folders and other user accounts are blocked, important files ask for your confirmation first, and cleanup defaults to the **Recycle Bin** so you can usually restore files (see [Limits](#limits-please-read)).
- **Light and Dark Mode:** Switch themes anytime from the top-left corner.
- **Five languages:** English, Spanish, French, German and Portuguese. Choose yours in **Settings**.
- **Private by design:** Scans, settings and cleanup records stay on your own computer. The internet is used only for two optional features, both off by default: the update check and the AI Cleanup Advisor (see [Privacy](#privacy)).
- **Least privilege:** DriveSweep runs as a standard user. It asks for Administrator rights only when you choose **Restart as Admin** for system level tasks.

---

## Step-by-Step Installation (Windows)

Choose **Option A** (standard Windows installer, recommended for most users) or **Option B** (portable app with no installation).

DriveSweep runs on 64 bit Windows 10 (1809 or later) and Windows 11, including Windows 11 on ARM through Windows' built in x64 emulation. See [docs/PLATFORMS.md](docs/PLATFORMS.md) for ARM and Microsoft Store notes.

### Option A: Windows Installer (Recommended)

1. Open the **[GitHub Releases](https://github.com/rauell1/drive-sweep/releases)** page.
2. Under the latest release (**Assets** section at the bottom), click **`DriveSweep-Setup-0.10.0.exe`** (or the newest version listed) to download it.
3. Open your `Downloads` folder and double-click the downloaded `DriveSweep-Setup-...exe` file.
4. **If Windows shows a "Windows protected your PC" (SmartScreen) blue popup:**
   - DriveSweep releases are not code signed yet (see [Code Signing Policy](#code-signing-policy)), so Windows shows this for a publisher it does not know. Before running, you can [verify the download](#verifying-downloads) against `SHA256SUMS.txt` and its build provenance.
   - Click **More info**, then click **Run anyway**.
5. **Accept the Administrator prompt (UAC):** Click **Yes** when Windows asks if Setup can make changes to your device. Setup needs this to install into `Program Files`. The app itself then runs as a standard user.
6. Follow the setup wizard (**Next -> Install -> Finish**). Leave **Launch DriveSweep** checked to open the app right away, or open **DriveSweep** anytime from your Start Menu or Desktop shortcut.

### Option B: Portable Version (No Installer)

1. Open the **[GitHub Releases](https://github.com/rauell1/drive-sweep/releases)** page.
2. Under **Assets**, download **`DriveSweep.exe`** (single-file app) or **`DriveSweep-win64.zip`** (unzip it to any folder you like).
3. Double-click **`DriveSweep.exe`** and click **More info -> Run anyway** if SmartScreen appears. No Administrator prompt appears until you choose **Restart as Admin** inside the app.

---

## How to Use DriveSweep

### 1. Quick Clean (Easiest Way to Free Space)
1. When DriveSweep opens, **Quick Clean** scans your PC automatically for safe, regenerable temporary files and app caches.
2. Each item is grouped clearly (`Windows & Temp`, `Web Browsers`, `Desktop Apps`, `AI & Coding Tools`, `Dev Editors & Packages`, `Custom Folders`, `Other App Caches`) and labeled **Safe** or **Review**. Only recognised caches and temporary items are called Safe.
3. Click **Add Custom Folder** anytime to save any custom cleanup folder to your **Custom Folders** list (critical Windows system folders stay blocked).
4. Tick the items you want to clean. Use **Safe Only**, **Review** or the search box to narrow the list, and the shield button to always keep an item.
5. Click **Review & Clean Selected** in the bar at the bottom. Check the list, keep **Recycle Bin (Safe)** selected (recommended), and confirm.
   - Want a record first? In that review, click **Export CSV** to save exactly what would be removed. Exporting deletes nothing.
   - Changed your mind afterwards? Open **Cleanup Log** and click **Undo** to put the files from a Recycle Bin cleanup back where they were.
6. Windows system temp folders (such as `C:\Windows\Temp` and Windows Update downloads) need Administrator rights. Click **Restart as Admin** in the sidebar when you want to include them.

### 2. Overview & Interactive Disk Map (Treemap & Sunburst)
1. Click any drive in the **Drives & Folders** sidebar (`C:`, `D:`, etc.) or **Scan Custom Folder...** to analyze it. When running as Administrator on a local NTFS drive root, DriveSweep uses fast NTFS Master File Table (MFT) scanning; otherwise it uses standard multi-threaded scanning.
2. Explore your drive with a **Zoomable Squarified Treemap** and **Radial Sunburst** toggle:
   - Click any folder to drill down infinitely deep with live breadcrumbs and synchronized breakdown tables.
   - Re-color tiles by **Category**, **Age**, or **Safety**, and adjust the minimum tile threshold to hide tiny clutter.
   - Stage items from any view into the **What-If Space Preview** bar to see projected savings before cleaning, or press **`Ctrl+K`** to open the **Command Palette** to jump to any tab, action, or scanned folder.
3. Export full scan summaries anytime via **Export CSV** or **Export JSON** (formula-injection safe).

### 3. Dev Projects, Explorer & Bloat, Duplicates & Trends
- **Dev Projects:** Groups coding repositories across scanned drives by manifest (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `pom.xml`, `build.gradle`), compares source vs. rebuildable cache weight (`node_modules`, `.venv`, `target`, `.next`, `dist`), shows project idle days and exact rebuild commands, and lets you stage stale caches (`>90d`) in one click.
- **Explorer & Bloat:** Six views in one workspace:
  - **All-Drives Bloat:** Scans every local fixed drive for leftover installers, temporary dumps, stale build caches, and cross-drive duplicates.
  - **Largest Files** & **Dev & Cache Bloat:** Filterable, sortable tables across the entire scanned drive.
  - **Find Any File:** Paginated full-drive search by filename, extension (e.g. `.iso`, `.mp4`), minimum size in MB, category, or age (`>30d` to `>1 year`).
  - **Exact SHA-256 Duplicates:** Byte-size + SHA-256 verification with selectable keep strategy (**Keep Newest**, **Keep Oldest**, **Keep Shortest Path**) and one-click **Select Extra Copies**.
  - **Versioned & Copy Clones:** Detects same-size copies and multiple versions of the same installer/archive.
- **Trends & Diff:** Automatically saves compact local storage snapshots after scans and cleanups, plots usage over time, and diffs any two snapshots to highlight **Growing**, **New**, **Reclaimed**, and **Removed** folders.
- **Optional AI Cleanup Advisor (Off by Default):** Opt-in path-metadata verdicts and batch cleanup plans using NVIDIA NIM's free `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` model (API key encrypted locally with Windows DPAPI) or a 100% local Ollama instance. File contents are never read or uploaded.

### 4. System & RAM
Click **System & RAM** in the sidebar.

**What's using my memory:**
- **Overview:** How your memory splits into **In use**, **Cached** (recently used files that Windows hands back instantly when an app needs them) and **Free**, plus how much apps have reserved compared with the limit (RAM plus page file). It updates every 10 seconds while the page is open.
- **A plain verdict:** **Memory is fine**, **busy** or **running low**, based on what actually slows a PC down: little memory left to hand out, or reservations close to the limit. A full-looking bar is normal; Windows uses spare memory as cache on purpose.
- **Apps using the most memory:** Each program once, with all its processes added together, sized by the memory it uses on its own, like the Memory column in Task Manager. Memory shared between processes is not counted several times, so browsers are not overstated. Windows processes and other accounts are labelled.
- DriveSweep does not "boost" or trim memory: Windows manages RAM well by itself, and forcing memory out only makes apps slower while they load it back. If memory is running low, closing an app you are not using is what helps.
- **Close App:** Asks every window of an app to close, exactly like clicking its X button, after you confirm. The app can ask you to save, and anything it does not close stays open: DriveSweep never force-kills it. Only apps running under your own account can be closed; Windows system processes, services and other accounts are never touched.
- **Startup Programs:** Turn programs that start with Windows on or off. The list covers the Run entries (64 and 32 bit) and the Startup folders, and uses the same setting as Task Manager's Startup tab, so nothing is deleted and you can turn an entry back on at any time. Entries for all users need Administrator rights.

**Windows space:**
- **Windows Recycle Bin:** View total size, per-drive Recycle Bin breakdown chips, and item count, open Recycle Bin directly, or empty it after confirmation (and record the cleanup in Cleanup Log).
- **Old Download Installers (14 / 30 / 90 days):** Filter old `.exe`, `.msi`, `.zip`, `.iso`, and archive installers in `Downloads` and queue selected items for cleanup.
- **WinSxS Component Store (DISM):** Safely analyze and trim superseded Windows Update backups with structured KPI readouts and Administrator Cleanup Log recording.
- **Hibernation & Virtual Disks:** View `hiberfil.sys` size, enable/disable Windows hibernation in one click, inspect WSL2 / Docker `.vhdx` virtual disks with proportional usage bars, reveal files in Explorer, and run one-click **Shrink Disk** compaction right inside the app. Shrinking first runs `wsl --shutdown`, which closes every running Linux distribution and Docker Desktop's engine, so DriveSweep asks you to confirm first.

### 5. Always Keep, Cleanup Log, Undo & Scheduled Tasks
- **Always Keep:** Protect any folder or file from deletion across every page by clicking **Keep** on any row, or by opening **Always Keep** in the sidebar and clicking **+ Add Folder...**. You can remove protected paths from this list anytime.
- **Cleanup Log:** Shows a local record of past cleanups on your PC, with the lifetime space freed. Emptying the Recycle Bin is listed but not added to that total, so the same files are never counted twice.
- **Undo:** Puts the files from your most recent Recycle Bin cleanup back in their original folders. Earlier Recycle Bin cleanups have their own **Undo** button in the log while their files are still in the Recycle Bin. It only restores items that cleanup moved, and never overwrites a file that exists again; anything it cannot restore stays in the Recycle Bin. A cleanup made with **Delete Forever** cannot be undone.
- **Settings:** Switch UI language (`English`, `Español`, `Français`, `Deutsch`, `Português`), set up the optional schedule, verify local storage privacy, and check or install updates via GitHub Releases Setup.
- **Optional schedule (Windows Task Scheduler):** Off by default. It can warn you when a drive runs low on space, and, if you also tick **Also clean Safe items automatically**, move the Quick Clean items marked **Safe** and recommended to the Recycle Bin on the same schedule. Always Keep items, items whose app is running, **Review** items and your custom folders are skipped, and every run appears in the Cleanup Log, where you can undo it.

### 6. Updates
Open **Settings** (left sidebar) -> **Check for Updates**. DriveSweep checks GitHub Releases over HTTPS and updates **the copy you are running**:

| How you run DriveSweep | What gets downloaded | What happens |
| --- | --- | --- |
| Installed with Setup | `DriveSweep-Setup-x.y.z.exe` | Setup upgrades your installed copy in place and reopens DriveSweep. |
| Portable `DriveSweep.exe` | `DriveSweep.exe` | The new file is saved in the **same folder** as your `DriveSweep.exe`. DriveSweep closes, swaps the new version in (keeping `DriveSweep.exe.old` as a backup), and reopens. |
| Folder version from `DriveSweep-win64.zip` | `DriveSweep-win64.zip` | The zip is saved and unpacked in the **same folder**. DriveSweep closes, replaces its program files with the new ones (keeping a backup in `_update_old`), and reopens. Other files you keep in that folder are left alone. |

Every update is checked before anything is replaced:
- Only official `github.com/rauell1/drive-sweep` release downloads newer than your current version are accepted.
- The file's SHA-256 must match `SHA256SUMS.txt`, and it is checked again right before the swap.
- The Authenticode signature is checked. Once DriveSweep builds are signed, updates must be signed by the same publisher.
- If the swap fails, or the new version closes without opening its window, the previous version is restored and started again automatically. The backup is deleted once the new version's window has opened.

A portable copy must be in a folder you can write to (for example not inside `Program Files`); otherwise DriveSweep asks you to move it or use Setup. Checking on startup is **off by default**; you can turn it on during first run or in Settings.

---

## Safety Protections Built In

- **Personal folders are never auto-selected:** Quick Clean never selects your `Downloads`, `OneDrive`, `CrossDevice`, `Documents`, `Desktop`, `Pictures`, `Music`, or `Videos` folders.
- **System and other accounts blocked:** Essential Windows folders (`Windows`, `Program Files`, `ProgramData\Microsoft`, `Boot`, `Recovery`, and similar), the `Users` folder itself, and other user accounts' profiles (including `Public` and `Default`) are blocked from deletion.
- **Folder links are never followed:** If a path goes through a junction, symbolic link or mount point, DriveSweep refuses to clean through it. Deleting a link removes only the link, never the folder it points to.
- **Always Keep is enforced twice:** Your Always Keep list is checked in the interface and again by the cleanup engine right before anything is removed.
- **Permission prompt on important items:** Deleting databases, code repositories, executables, `Windows.old`, or selecting **Delete Forever** always asks for explicit confirmation first.
- **Clean parent/child math:** Selecting both a folder and files inside it never counts or deletes anything twice.
- **Apps are closed, never killed:** **Close App** asks an app to close the way its X button does, after you confirm, and only for apps running under your own account.

### Limits (please read)

These protections reduce risk; they do not remove it. You decide what is removed, so **back up anything important first**.

- **The Recycle Bin is not a guarantee.** Network and removable drives have no Recycle Bin (DriveSweep skips those items in Recycle Bin mode instead of deleting them), paths longer than about 255 characters cannot go there, and Windows may permanently delete an item that is too large for the Recycle Bin.
- **Delete Forever cannot be undone.**
- **Removing `Windows.old`** ends your ability to roll back to your previous Windows version.

---

## Diagnostics & Winget Packaging

- **Crash & Diagnostics Log:** Rotating logs (`drivesweep.log`, up to 1 MB x 3 backups) are stored in `%LOCALAPPDATA%\DriveSweep\drivesweep.log` and capture unhandled Python exceptions and UI `window.onerror` / `unhandledrejection` events. Logs can contain file and folder paths. Open them from **Settings -> Open Diagnostics Log**, or erase them with **Clear Diagnostics Log**.
- **Winget:** manifests live in `packaging/winget/` (schema 1.12.0). See [packaging/winget/README.md](packaging/winget/README.md) for how to submit DriveSweep to the winget community repository so users can run `winget install rauell1.DriveSweep`.

## Code Signing Policy

**Current status: DriveSweep releases are not code signed.** Windows SmartScreen may therefore show "Windows protected your PC" the first time you run a download; click **More info > Run anyway** once you have verified the file (see [Verifying downloads](#verifying-downloads)). Each release states in its notes whether its files are signed.

The project applied for free code signing from [SignPath Foundation](https://signpath.org) in November 2026. The application was not approved yet because the Foundation requires a project to show more public visibility first (community adoption, independent references and sustained activity); the decision was not about the code. The project will reapply as it grows. Until then releases stay unsigned on purpose, rather than switching to a paid certificate that would later change the publisher name and break automatic updates.

Once a signed release is published, its notes will carry this notice: _Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org)._

### Verifying downloads

Every release includes three ways to check that a file is genuine and unchanged:

1. **Checksum.** In PowerShell, compare the file's hash with the matching line in `SHA256SUMS.txt` from the same release:
   ```powershell
   (Get-FileHash .\DriveSweep-Setup-0.10.0.exe -Algorithm SHA256).Hash.ToLower()
   ```
2. **Build provenance.** Proves the file was built by this repository's GitHub Actions workflow from a specific commit (requires the [GitHub CLI](https://cli.github.com)):
   ```powershell
   gh attestation verify .\DriveSweep-Setup-0.10.0.exe --repo rauell1/drive-sweep
   ```
3. **Software bill of materials.** `DriveSweep-sbom.cdx.json` lists every bundled Python package and version.

DriveSweep's built in updater does the checksum check automatically before installing anything.

### Project Team & Roles
- **Authors / Maintainers / Approvers:** [Roy Otieno (@rauell1)](https://github.com/rauell1)
- All source code changes are committed to the public repository and built through the GitHub Actions workflow in [.github/workflows/ci-release.yml](https://github.com/rauell1/drive-sweep/blob/main/.github/workflows/ci-release.yml). Every third party action is pinned to a commit SHA and every Python dependency is installed from the hash-locked `requirements-dev.lock`.
- The pipeline signs in the correct order: the app executables first, then the zip and installer are built from the signed files, then the installer itself is signed.
- The pipeline is ready to sign as soon as a provider is set up; see [docs/CODE_SIGNING.md](docs/CODE_SIGNING.md) for the current plan and the setup steps. The SignPath artifact configurations live in [`.signpath/artifact-configurations/`](.signpath/artifact-configurations/).
- Tagged releases are never published with SignPath's test certificate; test signing runs only through **Run workflow**.

---

## Privacy

DriveSweep has no accounts, analytics, telemetry or ads. Scans, settings, history and logs stay in `%LOCALAPPDATA%\DriveSweep` on your own device. Two optional features use the internet, and both are **off by default**: the update check sends a standard HTTPS request to GitHub, which sees your IP address and the DriveSweep version, and the AI Cleanup Advisor sends the paths, names, sizes and ages of the items you ask about to NVIDIA, or only to your own PC if you choose Ollama. File contents are never sent. Read the full [Privacy Policy](PRIVACY.md).

---

## License, Warranty & Trademarks

- DriveSweep is released under the [MIT License](LICENSE) and is provided **"as is", without warranty of any kind**. The authors are not liable for lost data or other damage arising from its use.
- Bundled third party components and their licenses are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt), which also ships with every release.
- DriveSweep is an independent project and is not affiliated with or endorsed by Microsoft, Google, Mozilla, Valve, or any other company whose software it can clean. Product names are trademarks of their owners and are used only to describe compatibility.

---

## Contributing and Security

- Bug reports, ideas, translations and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
- Found a security problem? Please report it privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

---

## Building from Source (For Developers)

```powershell
git clone https://github.com/rauell1/drive-sweep.git
cd drive-sweep
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --require-hashes -r requirements-dev.lock
.\.venv\Scripts\python.exe main.py
```

- DriveSweep starts as a standard user. To start it elevated directly:
  ```powershell
  .\.venv\Scripts\python.exe main.py --elevate
  ```
- Run automated tests:
  ```powershell
  .\.venv\Scripts\python.exe -m pytest -v
  ```
- Build Windows portable executables and checksums (and the Inno Setup installer if `ISCC.exe` is installed). CI runs the same script in stages (`-Stage Binaries`, `Package`, `Checksums`) so it can sign in between:
  ```powershell
  .\build.ps1
  ```
- Maintainer guide (branch protection, releasing with `scripts\bump_version.py`, dependency updates): [docs/MAINTAINING.md](docs/MAINTAINING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).
- After changing `requirements.txt` or `requirements-dev.txt`, regenerate the lock file with `python scripts\refresh_lock.py` (needs uv), and regenerate `THIRD_PARTY_NOTICES.txt` with `python scripts\collect_licenses.py`.
