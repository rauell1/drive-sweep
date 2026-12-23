import { L } from "../lib/i18n";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Code2,
  CornerDownLeft,
  Cpu,
  Download,
  File as FileIcon,
  Folder,
  FolderOpen,
  HardDrive,
  History,
  LayoutGrid,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import type {
  ActiveSource,
  AdvisorTarget,
  AppLanguage,
  DriveInfo,
  StorageNode,
  WorkspaceTab,
} from "../types";
import { formatBytes, middleTruncatePath } from "../lib/format";
import { t } from "../lib/i18n";
import { useDialog } from "../lib/useDialog";

interface CommandPaletteProps {
  lang: AppLanguage;
  tree: StorageNode;
  drives: DriveInfo[];
  sourceKind: ActiveSource["kind"];
  theme: "light" | "dark";
  onClose: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onJumpToPathInMap: (path: string) => void;
  onAskAdvisor: (target: AdvisorTarget) => void;
  onTriggerLocalScan: () => void;
  onRescanDrive: () => void;
  onOpenBatchAiPlan: () => void;
  onSaveSnapshot: () => void;
  onToggleTheme: () => void;
  onSwitchDrive: (drivePath: string) => void;
  onExportTree: (format: "csv" | "json") => void;
}

interface PaletteEntry {
  id: string;
  group: "Actions" | "Navigate" | "Folders & Files";
  label: string;
  subtitle?: string;
  sizeBytes?: number;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
  advisorTarget?: AdvisorTarget;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  lang,
  tree,
  drives,
  sourceKind,
  theme,
  onClose,
  onNavigateTab,
  onJumpToPathInMap,
  onAskAdvisor,
  onTriggerLocalScan,
  onRescanDrive,
  onOpenBatchAiPlan,
  onSaveSnapshot,
  onToggleTheme,
  onSwitchDrive,
  onExportTree,
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  useDialog(boxRef, onClose);

  const indexedNodes = useMemo(() => {
    const out: StorageNode[] = [];
    function walk(node: StorageNode) {
      if (node.path !== tree.path && node.size > 0) {
        out.push(node);
      }
      if (node.children) {
        for (const c of node.children) walk(c);
      }
    }
    walk(tree);
    out.sort((a, b) => b.size - a.size);
    return out;
  }, [tree]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();

    const staticActions: PaletteEntry[] = [
      {
        id: "act-ai-plan",
        group: "Actions",
        label: t(lang, "aiCleanupPlan"),
        subtitle: L("Let the AI advisor sort the largest items by what to clean first"),
        icon: Sparkles,
        onSelect: () => {
          onClose();
          onOpenBatchAiPlan();
        },
      },
      {
        id: "act-scan-local",
        group: "Actions",
        label: L("Scan Custom Folder..."),
        subtitle: L("Pick any folder on your PC to analyze"),
        icon: FolderOpen,
        onSelect: () => {
          onClose();
          onTriggerLocalScan();
        },
      },
      {
        id: "act-rescan",
        group: "Actions",
        label: L("Re-scan Active Drive"),
        subtitle: L("Read the current drive or folder again"),
        icon: RefreshCw,
        onSelect: () => {
          onClose();
          onRescanDrive();
        },
      },
      {
        id: "act-snapshot",
        group: "Actions",
        label: t(lang, "saveSnapshot"),
        subtitle: L("Save the current sizes to compare later in Trends"),
        icon: Camera,
        onSelect: () => {
          onClose();
          onSaveSnapshot();
        },
      },
      {
        id: "act-theme",
        group: "Actions",
        label: theme === "dark" ? L("Switch to Light Mode") : L("Switch to Dark Mode"),
        subtitle: L("Change the color theme"),
        icon: theme === "dark" ? Sun : Moon,
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      ...drives.map((d) => ({
        id: `act-drive-${d.path}`,
        group: "Actions" as const,
        label: L("Scan Drive {name}", { name: d.name }),
        subtitle: `${L("{used} used of {total}", { used: d.used_human, total: d.total_human })} (${d.fstype || L("Local")})`,
        icon: HardDrive,
        onSelect: () => {
          onSwitchDrive(d.path);
          onClose();
        },
      })),
      {
        id: "act-export-csv",
        group: "Actions",
        label: t(lang, "exportCsv"),
        subtitle: L("Save the current scan as a CSV file"),
        icon: Download,
        onSelect: () => {
          onExportTree("csv");
          onClose();
        },
      },
      {
        id: "act-export-json",
        group: "Actions",
        label: t(lang, "exportJson"),
        subtitle: L("Save the current scan as a JSON report"),
        icon: Download,
        onSelect: () => {
          onExportTree("json");
          onClose();
        },
      },
    ];

    const navActions: PaletteEntry[] = [
      { id: "nav-overview", group: "Navigate", label: t(lang, "navOverview"), icon: LayoutGrid, onSelect: () => { onNavigateTab("overview"); onClose(); } },
      { id: "nav-quick", group: "Navigate", label: t(lang, "navQuickClean"), icon: Sparkles, onSelect: () => { onNavigateTab("quick-clean"); onClose(); } },
      { id: "nav-projects", group: "Navigate", label: t(lang, "navProjects"), icon: Code2, onSelect: () => { onNavigateTab("projects"); onClose(); } },
      { id: "nav-explorer", group: "Navigate", label: t(lang, "navExplorer"), icon: Search, onSelect: () => { onNavigateTab("explorer"); onClose(); } },
      { id: "nav-trends", group: "Navigate", label: t(lang, "navTrends"), icon: TrendingUp, onSelect: () => { onNavigateTab("trends"); onClose(); } },
      { id: "nav-system", group: "Navigate", label: t(lang, "navSystem"), icon: Cpu, onSelect: () => { onNavigateTab("system"); onClose(); } },
      { id: "nav-exclusions", group: "Navigate", label: t(lang, "navExclusions"), icon: Shield, onSelect: () => { onNavigateTab("exclusions"); onClose(); } },
      { id: "nav-history", group: "Navigate", label: t(lang, "navHistory"), icon: History, onSelect: () => { onNavigateTab("history"); onClose(); } },
      { id: "nav-settings", group: "Navigate", label: t(lang, "navSettings"), icon: Settings, onSelect: () => { onNavigateTab("settings"); onClose(); } },
    ];

    const matches = (item: PaletteEntry) => {
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        (item.subtitle || "").toLowerCase().includes(q)
      );
    };

    const matchedActions = staticActions.filter(matches).slice(0, q ? 6 : 4);
    const matchedNav = navActions.filter(matches).slice(0, q ? 5 : 4);

    const matchedNodes: PaletteEntry[] = indexedNodes
      .filter((n) =>
        !q
          ? n.kind === "dir"
          : n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q)
      )
      .slice(0, q ? 14 : 6)
      .map((node) => ({
        id: `node-${node.id}`,
        group: "Folders & Files",
        label: node.name,
        subtitle: middleTruncatePath(node.path, 66),
        sizeBytes: node.size,
        icon: node.kind === "dir" ? Folder : FileIcon,
        onSelect: () => {
          onJumpToPathInMap(node.path);
          onClose();
        },
        advisorTarget: {
          path: node.path,
          name: node.name,
          kind: node.kind,
          sizeBytes: node.size,
          itemCount: node.itemCount,
          modifiedAt: node.modifiedAt,
          ageDays: node.ageDays,
          ext: node.ext,
          category: node.category,
          sourceType: sourceKind,
          existingNote: node.riskReason,
        },
      }));

    return [...matchedActions, ...matchedNav, ...matchedNodes];
  }, [
    query,
    lang,
    theme,
    drives,
    indexedNodes,
    sourceKind,
    onClose,
    onOpenBatchAiPlan,
    onTriggerLocalScan,
    onRescanDrive,
    onSaveSnapshot,
    onToggleTheme,
    onSwitchDrive,
    onExportTree,
    onNavigateTab,
    onJumpToPathInMap,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((prev) => (entries.length > 0 ? (prev + 1) % entries.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((prev) =>
          entries.length > 0 ? (prev - 1 + entries.length) % entries.length : 0
        );
      } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
        const chosen = entries[activeIndex];
        if (chosen) {
          e.preventDefault();
          if (e.shiftKey && chosen.advisorTarget) {
            onClose();
            onAskAdvisor(chosen.advisorTarget);
          } else {
            chosen.onSelect();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [entries, activeIndex, onClose, onAskAdvisor]);

  // Keep the highlighted row in view while the arrow keys move through a long list.
  useEffect(() => {
    document.getElementById(`palette-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const groupLabel: Record<PaletteEntry["group"], string> = {
    Actions: L("Actions"),
    Navigate: L("Navigate"),
    "Folders & Files": L("Folders & Files"),
  };
  let lastGroup: string | null = null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-slate-950/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        ref={boxRef}
        className="w-full max-w-[590px] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-hidden flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label={L("Quick jump command palette")}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={entries[activeIndex] ? `palette-${activeIndex}` : undefined}
            aria-label={L("Search")}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={L("Jump to any folder, file, workspace view, or action...")}
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label={L("Close palette")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div id="palette-results" role="listbox" aria-label={L("Search results")} className="max-h-[min(420px,60vh)] overflow-y-auto py-1.5">
          {entries.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {L("No matching commands, folders, or files found.")}
            </div>
          ) : (
            entries.map((entry, idx) => {
              const Icon = entry.icon;
              const isSelected = idx === activeIndex;
              const showGroup = entry.group !== lastGroup;
              lastGroup = entry.group;

              return (
                <React.Fragment key={entry.id}>
                  {showGroup && (
                    <div role="presentation" className="px-4 pt-2 pb-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
                      {groupLabel[entry.group]}
                    </div>
                  )}
                  <div
                    id={`palette-${idx}`}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={entry.onSelect}
                    className={`mx-2 px-2.5 py-2 rounded-md cursor-pointer flex items-center justify-between gap-2.5 transition-colors ${
                      isSelected
                        ? "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-200"
                        : "text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isSelected
                            ? "text-blue-600 dark:text-blue-400"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{entry.label}</div>
                        {entry.subtitle && (
                          <div
                            className={`text-[11px] font-mono dark:text-slate-400 truncate ${
                              isSelected ? "text-slate-600" : "text-slate-500"
                            }`}
                          >
                            {entry.subtitle}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {entry.sizeBytes != null && (
                        <span className="font-mono tabular-nums text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          {formatBytes(entry.sizeBytes)}
                        </span>
                      )}
                      {entry.advisorTarget && (
                        // A row in a list box may not hold a button, so this is the mouse shortcut
                        // for Shift+Enter.
                        <span
                          aria-hidden="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            onClose();
                            onAskAdvisor(entry.advisorTarget!);
                          }}
                          className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-100/70 dark:hover:bg-blue-900/50"
                          title={L("Ask AI Cleanup Advisor (Shift+Enter)")}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </span>
                      )}
                      {isSelected && (
                        <CornerDownLeft className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      )}
                    </div>
                  </div>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span>↑↓ {L("Navigate")}</span>
            <span>↵ {L("Select")}</span>
            <span>{L("Esc Close")}</span>
          </div>
          <span className="font-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
