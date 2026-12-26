"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type StagedUploadPurpose = "invoice" | "item-photo" | "screenshot";
export type StagedUploadStatus = "queued" | "uploading" | "completed" | "failed" | "cancelled";

export type StagedUploadEntry = {
  localId: string;
  fieldKey: string;
  fileName: string;
  size: number;
  purpose: StagedUploadPurpose;
  status: StagedUploadStatus;
  progress: number;
  stagedId?: string;
  error?: string;
};

type InternalEntry = StagedUploadEntry & { file: File; clientUploadId: string };

function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function formatBytes(size: number): string {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))}KB`;
  return `${(size / 1024 / 1024).toFixed(1)}MB`;
}

export function useStagedUploadQueue(orderId: string) {
  const [entries, setEntries] = useState<InternalEntry[]>([]);
  const entriesRef = useRef<InternalEntry[]>([]);
  const requestsRef = useRef(new Map<string, XMLHttpRequest>());
  const activeRef = useRef(0);
  const mountedRef = useRef(true);
  const suppressPumpRef = useRef(false);
  const pumpRef = useRef<() => void>(() => undefined);

  const replaceState = useCallback((next: InternalEntry[]) => {
    entriesRef.current = next;
    if (mountedRef.current) setEntries(next);
  }, []);

  const patchEntry = useCallback((localId: string, patch: Partial<InternalEntry>) => {
    replaceState(entriesRef.current.map((entry) =>
      entry.localId === localId ? { ...entry, ...patch } : entry,
    ));
  }, [replaceState]);

  const deleteRemote = useCallback((stagedId: string) => {
    void fetch(`/api/uploads/staging?id=${encodeURIComponent(stagedId)}`, {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }).catch(() => undefined);
  }, []);

  const startUpload = useCallback((entry: InternalEntry) => {
    const xhr = new XMLHttpRequest();
    requestsRef.current.set(entry.localId, xhr);
    xhr.open(
      "POST",
      `/api/uploads/staging?orderId=${encodeURIComponent(orderId)}&purpose=${encodeURIComponent(entry.purpose)}`,
    );
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", entry.file.type || "application/octet-stream");
    xhr.setRequestHeader("X-Upload-Client-Id", entry.clientUploadId);
    xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");
    const isCurrentRequest = () => requestsRef.current.get(entry.localId) === xhr;
    xhr.upload.onprogress = (event) => {
      if (isCurrentRequest() && event.lengthComputable) {
        patchEntry(entry.localId, { progress: Math.min(99, Math.round((event.loaded / event.total) * 100)) });
      }
    };
    const finish = () => {
      if (!isCurrentRequest()) return;
      requestsRef.current.delete(entry.localId);
      activeRef.current = Math.max(0, activeRef.current - 1);
      pumpRef.current();
    };
    xhr.onload = () => {
      if (!isCurrentRequest()) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const result = JSON.parse(xhr.responseText) as { id?: string };
          if (!result.id) throw new Error();
          patchEntry(entry.localId, { status: "completed", progress: 100, stagedId: result.id, error: undefined });
        } catch {
          patchEntry(entry.localId, { status: "failed", error: "服务器返回的上传结果无效" });
        }
      } else {
        let message = "文件上传失败，请重试";
        try {
          const result = JSON.parse(xhr.responseText) as { error?: string };
          if (result.error) message = result.error;
        } catch {
        }
        patchEntry(entry.localId, { status: "failed", error: message });
      }
      finish();
    };
    xhr.onerror = () => {
      if (!isCurrentRequest()) return;
      patchEntry(entry.localId, { status: "failed", error: "网络连接中断，请重试" });
      finish();
    };
    xhr.onabort = () => {
      if (!isCurrentRequest()) return;
      patchEntry(entry.localId, { status: "cancelled", error: undefined });
      finish();
    };
    xhr.send(entry.file);
  }, [orderId, patchEntry]);

  const pump = useCallback(() => {
    if (!mountedRef.current || suppressPumpRef.current) return;
    while (activeRef.current < 2) {
      const next = entriesRef.current.find((entry) => entry.status === "queued");
      if (!next) return;
      activeRef.current += 1;
      patchEntry(next.localId, { status: "uploading", progress: 0, error: undefined });
      startUpload(next);
    }
  }, [patchEntry, startUpload]);
  useEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  useEffect(() => {
    pump();
  }, [entries, pump]);

  const discardLocal = useCallback((localId: string) => {
    const entry = entriesRef.current.find((candidate) => candidate.localId === localId);
    if (!entry) return;
    suppressPumpRef.current = true;
    try {
      requestsRef.current.get(localId)?.abort();
      if (entry.stagedId) deleteRemote(entry.stagedId);
      replaceState(entriesRef.current.filter((candidate) => candidate.localId !== localId));
    } finally {
      suppressPumpRef.current = false;
    }
    pumpRef.current();
  }, [deleteRemote, replaceState]);

  const retry = useCallback((localId: string) => {
    const entry = entriesRef.current.find((candidate) => candidate.localId === localId);
    if (!entry || (entry.status !== "failed" && entry.status !== "cancelled")) return;
    patchEntry(localId, {
      status: "queued",
      progress: 0,
      error: undefined,
      clientUploadId: newId("client"),
    });
    pumpRef.current();
  }, [patchEntry]);

  const replace = useCallback((fieldKey: string, files: File[], purpose: StagedUploadPurpose): string[] => {
    const oldEntries = entriesRef.current.filter((entry) => entry.fieldKey === fieldKey);
    let addedIds: string[] = [];
    suppressPumpRef.current = true;
    try {
      for (const entry of oldEntries) {
        requestsRef.current.get(entry.localId)?.abort();
        if (entry.stagedId) deleteRemote(entry.stagedId);
      }
      const added = files.map((file) => ({
        localId: newId("upload"),
        fieldKey,
        fileName: file.name,
        size: file.size,
        purpose,
        status: "queued" as const,
        progress: 0,
        file,
        clientUploadId: newId("client"),
      }));
      replaceState([
        ...entriesRef.current.filter((entry) => entry.fieldKey !== fieldKey),
        ...added,
      ]);
      addedIds = added.map((entry) => entry.localId);
    } finally {
      suppressPumpRef.current = false;
    }
    pumpRef.current();
    return addedIds;
  }, [deleteRemote, replaceState]);

  const discardAll = useCallback(() => {
    suppressPumpRef.current = true;
    try {
      for (const entry of entriesRef.current) {
        requestsRef.current.get(entry.localId)?.abort();
        if (entry.stagedId) deleteRemote(entry.stagedId);
      }
      requestsRef.current.clear();
      activeRef.current = 0;
      replaceState([]);
    } finally {
      suppressPumpRef.current = false;
    }
  }, [deleteRemote, replaceState]);

  const forgetAll = useCallback(() => {
    requestsRef.current.clear();
    activeRef.current = 0;
    replaceState([]);
  }, [replaceState]);

  useEffect(() => () => {
    mountedRef.current = false;
    suppressPumpRef.current = true;
    for (const entry of entriesRef.current) {
      requestsRef.current.get(entry.localId)?.abort();
      if (entry.stagedId) deleteRemote(entry.stagedId);
    }
    requestsRef.current.clear();
    activeRef.current = 0;
  }, [deleteRemote]);

  const summary = useMemo(() => {
    const total = entries.reduce((sum, entry) => sum + entry.size, 0);
    const uploaded = entries.reduce((sum, entry) => sum + entry.size * (entry.progress / 100), 0);
    const pending = entries.some((entry) => entry.status === "queued" || entry.status === "uploading");
    const failed = entries.some((entry) => entry.status === "failed");
    const complete = entries.length === 0 || (!pending && !failed && entries.every((entry) => entry.status === "completed"));
    return {
      total,
      uploaded,
      progress: total > 0 ? Math.round((uploaded / total) * 100) : 100,
      pending,
      failed,
      complete,
    };
  }, [entries]);

  return {
    entries: entries.map((entry) => ({
      localId: entry.localId,
      fieldKey: entry.fieldKey,
      fileName: entry.fileName,
      size: entry.size,
      purpose: entry.purpose,
      status: entry.status,
      progress: entry.progress,
      stagedId: entry.stagedId,
      error: entry.error,
    })),
    replace,
    discardLocal,
    retry,
    discardAll,
    forgetAll,
    getStagedId: (localId: string) => entriesRef.current.find((entry) => entry.localId === localId)?.stagedId,
    summary,
  };
}

export function StagedUploadProgress({ entries, summary, onRetry }: {
  entries: StagedUploadEntry[];
  summary: { total: number; uploaded: number; progress: number; pending: boolean; failed: boolean; complete: boolean };
  onRetry?: (localId: string) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl border border-border-subtle bg-card p-3" aria-live="polite">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>文件上传进度</span>
        <span className="text-muted-foreground">{summary.progress}%（{formatBytes(summary.uploaded)} / {formatBytes(summary.total)}）</span>
      </div>
      <div role="progressbar" aria-label="文件上传总进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={summary.progress} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${summary.progress}%` }} />
      </div>
      <div className="max-h-36 space-y-1 overflow-y-auto text-xs">
        {entries.map((entry) => (
          <div key={entry.localId} className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate" title={entry.fileName}>{entry.fileName}</span>
              <span className={entry.status === "failed" ? "text-danger" : entry.status === "completed" ? "text-success" : "text-muted-foreground"}>
                {entry.status === "queued" ? "等待中" : entry.status === "uploading" ? `${entry.progress}%` : entry.status === "completed" ? "已完成" : entry.status === "cancelled" ? "已取消" : "失败"}
              </span>
              {entry.status === "failed" && onRetry ? (
                <button type="button" className="touch-hitbox text-primary hover:underline" onClick={() => onRetry(entry.localId)}>重试</button>
              ) : null}
            </div>
            {entry.error ? <p className="break-words text-danger">{entry.error}</p> : null}
          </div>
        ))}
      </div>
      {summary.failed ? <p className="text-xs text-danger">有文件上传失败，请重试后再提交。</p> : null}
    </div>
  );
}
