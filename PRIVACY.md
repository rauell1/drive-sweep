# DriveSweep Privacy Policy

_Last updated: 23 December 2026_

DriveSweep is a free, open source Windows app maintained by Roy Otieno ("we"). This policy explains what data the app handles and where it goes.

## Summary

* DriveSweep has **no accounts, no analytics, no telemetry and no advertising**.
* Scans, settings, history and logs **stay on your PC**. We never receive them.
* DriveSweep connects to the internet only for two optional features, both **off by default**: the **update check** (GitHub) and the **AI Cleanup Advisor** (NVIDIA, or an Ollama server on your own PC).

## Data stored on your PC

DriveSweep stores the following in `%LOCALAPPDATA%\DriveSweep` (or the equivalent folder on other systems):

| File | Contents | Purpose |
| --- | --- | --- |
| `settings.json` | Theme, language, Always Keep list, custom cleanup folders, reminder settings, AI Advisor settings (a saved NVIDIA key is encrypted with Windows DPAPI for your account) | Remembers your choices |
| `history.jsonl` | Date, amount freed and paths of items you cleaned | Cleanup Log and lifetime total |
| `bloat_cache.json` | Paths and sizes found by the last All-Drives Bloat scan | Shows results at once next time instead of scanning every drive again |
| `snapshots.json` | Paths and sizes of the largest folders at the time of a scan (up to 30 snapshots per drive or folder) | Trends & Diff |
| `ai_cache.json` | Answers from the AI Cleanup Advisor and the paths they are about, only if you use it | Shows an earlier answer without asking again |
| `drivesweep.log` (plus up to 3 backups of 1 MB each) | Errors and actions, which can include file and folder paths | Troubleshooting |

You can delete this data at any time: **Settings > Clear Diagnostics Log**, **Cleanup Log > Clear Log**, or by deleting the folder. When you uninstall DriveSweep, the uninstaller offers to delete it for you.

Exported scan reports (CSV or JSON) are saved only where you choose.

## Information read on your PC

To show what uses space and memory, DriveSweep reads information on your PC while it runs. None of it is stored beyond the files listed above, and none of it leaves your PC unless you use the AI Cleanup Advisor described below:

* **Files and folders** you scan, to measure their size and age.
* **Running apps** (names and memory use) for **System & RAM**, and to warn when an app whose cache you selected is open.
* **Startup programs** (the Windows Run entries, the Startup folders and Task Manager's on or off setting) for **Startup Programs**. DriveSweep changes these only when you switch one on or off.

When you run DriveSweep as Administrator, verified update installers and temporary helper scripts are kept briefly in `%ProgramData%\DriveSweep`, a folder only Administrators can change. The uninstaller removes it.

## Network connections

**Update check (optional, off by default).** If you turn on "Check GitHub Releases on startup", or click **Check for Updates**, DriveSweep sends a standard HTTPS request to GitHub (`api.github.com` and `github.com`). GitHub receives your **IP address** and a **User-Agent containing the DriveSweep version**. No file names, scan results, logs, settings or device identifiers are sent. GitHub, Inc. handles that request under the [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). We do not receive or see this data.

If you choose to install an update, DriveSweep downloads the installer and `SHA256SUMS.txt` from the project's GitHub Releases page.

**AI Cleanup Advisor (optional, off by default).** If you turn it on in Settings and then ask about an item or request a cleanup plan, DriveSweep sends a question to the provider you chose:

* **NVIDIA** (`integrate.api.nvidia.com`), using your own API key. NVIDIA receives your IP address, your key, and for each item you ask about: its path, name, size, age, number of files, category, DriveSweep's own rating and, for a single item, the names of up to 12 items next to it. A cleanup plan covers up to 20 items. Follow-up questions also send what you typed and the earlier answers. NVIDIA handles this under [its own privacy policy](https://www.nvidia.com/en-us/about-nvidia/privacy-policy/).
* **Ollama** running on your own PC. The same information goes only to that local server; other addresses are refused.

Your Windows user folder is sent as `%USERPROFILE%`, so your account name is not included there. Other folder and file names are sent as they are, so do not ask about items whose names are confidential. File contents are never read for this or sent. Nothing is sent until you ask.

DriveSweep makes no other network connections.

## Legal basis (GDPR and similar laws)

DriveSweep processes data locally on your device under your control. The optional update check and AI Cleanup Advisor are based on your **consent**, which you give by turning them on and can withdraw at any time by turning them off.

## Children

DriveSweep does not knowingly collect any personal data from anyone, including children.

## Changes and contact

Changes to this policy are published in this file in the [project repository](https://github.com/rauell1/drive-sweep). Questions can be raised in [GitHub Issues](https://github.com/rauell1/drive-sweep/issues).
