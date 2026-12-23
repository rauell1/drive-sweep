import { L } from "../lib/i18n";
import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  RefreshCw,
  Send,
  Shield,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  AdvisorTarget,
  AiAdviceRecord,
  CleanupTarget,
  FollowUpTurn,
} from "../types";
import { formatBytes, isPathExcluded, normPath } from "../lib/format";
import { useDialog } from "../lib/useDialog";
import { requestAiAdvice, requestAiFollowUp } from "../lib/api";

interface AiAdvisorDrawerProps {
  target: AdvisorTarget;
  aiCache: Record<string, AiAdviceRecord>;
  exclusions: string[];
  onClose: () => void;
  onAdviceCached: (path: string, record: AiAdviceRecord) => void;
  onToggleExclusion: (path: string) => void;
  onQueueCleanup: (targets: CleanupTarget[]) => void;
}

export const AiAdvisorDrawer: React.FC<AiAdvisorDrawerProps> = ({
  target,
  aiCache,
  exclusions,
  onClose,
  onAdviceCached,
  onToggleExclusion,
  onQueueCleanup,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advice, setAdvice] = useState<AiAdviceRecord | null>(null);
  const [question, setQuestion] = useState("");
  const [askingFollowUp, setAskingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const runRef = useRef(0);
  useDialog(boxRef, onClose);

  const runAnalysis = async (item: AdvisorTarget, bypassCache = false) => {
    const run = ++runRef.current;
    const key = normPath(item.path);
    if (!bypassCache && aiCache[key]) {
      setAdvice(aiCache[key]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setFollowUpError(null);
    try {
      const res = await requestAiAdvice(item);
      onAdviceCached(item.path, res);
      if (run === runRef.current) setAdvice(res);
    } catch (err) {
      if (run !== runRef.current) return;
      setAdvice(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (run === runRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    setQuestion("");
    setFollowUpError(null);
    runAnalysis(target, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.path]);

  const excluded = isPathExcluded(target.path, exclusions);
  const followUps: FollowUpTurn[] = advice?.followUps || [];

  const handleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q || !advice || askingFollowUp) return;
    setAskingFollowUp(true);
    setFollowUpError(null);
    try {
      const res = await requestAiFollowUp(target, advice, followUps, q);
      const nextRecord: AiAdviceRecord = {
        ...advice,
        followUps: [...followUps, { role: "user", text: q }, { role: "assistant", text: res.answer }],
      };
      setAdvice(nextRecord);
      onAdviceCached(target.path, nextRecord);
      setQuestion("");
    } catch (err) {
      setFollowUpError(err instanceof Error ? err.message : String(err));
    } finally {
      setAskingFollowUp(false);
    }
  };

  const verdictStyle =
    advice?.verdict === "safe"
      ? {
          icon: CheckCircle2,
          label: L("Safe to Delete"),
          box: "border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300",
        }
      : advice?.verdict === "keep"
        ? {
            icon: Lock,
            label: L("Keep: critical"),
            box: "border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300",
          }
        : {
            icon: AlertCircle,
            label: L("Review First"),
            box: "border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
          };

  const VerdictIcon = verdictStyle.icon;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/35 backdrop-blur-[1px]" onClick={onClose}>
      <div
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
        aria-modal="true"
        className="w-full max-w-[440px] h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
        role="dialog"
        aria-label={L("AI Cleanup Advisor")}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {L("AI Cleanup Advisor")}
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={loading}
              onClick={() => runAnalysis(target, true)}
              className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              title={L("Re-analyze with AI")}
              aria-label={L("Re-analyze with AI")}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={L("Close AI Advisor")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Target Metadata Summary */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-1">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {target.name}
          </div>
          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
            {target.path}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-0.5">
            <span>{formatBytes(target.sizeBytes)}</span>
            <span>·</span>
            <span>{target.kind === "dir" ? L("Folder") : L("File")}</span>
            {target.ageDays != null && (
              <>
                <span>·</span>
                <span>{L("{ageDays}d old", { ageDays: target.ageDays })}</span>
              </>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
            {L("Privacy: only the path, size, age, category and the names of nearby items are sent. File contents never leave this PC.")}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading ? (
            <div className="space-y-3 animate-pulse" role="status" aria-label={L("Loading...")}>
              <div className="h-14 rounded-md bg-slate-200 dark:bg-slate-800" />
              <div className="h-20 rounded-md bg-slate-100 dark:bg-slate-800/70" />
              <div className="h-20 rounded-md bg-slate-100 dark:bg-slate-800/70" />
              <div className="h-14 rounded-md bg-slate-100 dark:bg-slate-800/70" />
            </div>
          ) : error ? (
            <div className="border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 rounded-md p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {L("Advisor Request Failed")}
              </div>
              <p className="text-xs text-rose-700 dark:text-rose-300/90 leading-relaxed">{error}</p>
              <button
                type="button"
                onClick={() => runAnalysis(target, true)}
                className="px-3 py-1.5 text-xs font-medium rounded bg-rose-600 text-white hover:bg-rose-700"
              >
                {L("Retry Analysis")}
              </button>
            </div>
          ) : advice ? (
            <>
              {/* Verdict Banner */}
              <div className={`border rounded-md p-3.5 ${verdictStyle.box}`}>
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <VerdictIcon className="w-4 h-4 shrink-0" />
                  <span>{verdictStyle.label}</span>
                  <span className="opacity-50">·</span>
                  <span className="truncate">{advice.title}</span>
                </div>
                <p className="mt-1.5 text-xs opacity-90 leading-relaxed">
                  {advice.recommendedAction}
                </p>
              </div>

              {/* Structured Details */}
              <dl className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-md text-xs">
                <div className="p-3">
                  <dt className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
                    {L("Created By")}
                  </dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {advice.creator}
                  </dd>
                </div>
                <div className="p-3">
                  <dt className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
                    {L("What This Stores")}
                  </dt>
                  <dd className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                    {advice.whatItIs}
                  </dd>
                </div>
                <div className="p-3">
                  <dt className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
                    {L("Impact If Removed")}
                  </dt>
                  <dd className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                    {advice.impactIfDeleted}
                  </dd>
                </div>
                <div className="p-3">
                  <dt className="text-[11px] uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
                    {L("Regeneration / Rebuild")}
                  </dt>
                  <dd className="mt-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    {advice.rebuildHint}
                  </dd>
                </div>
              </dl>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {advice.confidenceNote}
              </p>

              {/* Direct Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onToggleExclusion(target.path)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                    excluded
                      ? "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                      : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  {excluded ? L("Protected in Always Keep") : L("Protect in Always Keep")}
                </button>

                {advice.verdict !== "keep" && !excluded && (
                  <button
                    type="button"
                    onClick={() => {
                      onQueueCleanup([
                        {
                          id: target.path,
                          label: target.name,
                          path: target.path,
                          sizeBytes: target.sizeBytes,
                          safety: advice.verdict === "safe" ? "safe" : "review",
                          reason: advice.recommendedAction,
                        },
                      ]);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {L("Queue for Cleanup")}
                  </button>
                )}
              </div>

              {/* Follow-up Q&A */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {L("Follow-up Questions")}
                </div>
                {followUps.length > 0 && (
                  <div className="space-y-2">
                    {followUps.map((turn, idx) => (
                      <div
                        key={idx}
                        className={`p-2.5 rounded-md text-xs leading-relaxed ${
                          turn.role === "user"
                            ? "bg-blue-50 dark:bg-blue-950/40 text-slate-900 dark:text-slate-100 ml-6"
                            : "bg-slate-100 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 mr-4"
                        }`}
                      >
                        {turn.text}
                      </div>
                    ))}
                  </div>
                )}
                {followUpError && (
                  <div className="text-xs text-rose-600 dark:text-rose-400">{followUpError}</div>
                )}
                <form onSubmit={handleFollowUp} className="flex gap-1.5">
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder={L("Ask about rebuild time, dependencies, or backups...")}
                    aria-label={L("Follow-up Questions")}
                    className="flex-1 px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={askingFollowUp || !question.trim()}
                    className="px-2.5 py-1.5 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40"
                    aria-label={L("Send follow-up question")}
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
