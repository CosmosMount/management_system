"use client";

import { useCallback, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Props = {
  src: string;
  previewSrc?: string;
  alt: string;
  loading?: "eager" | "lazy";
  width?: number;
  height?: number;
  className?: string;
  wrapperClassName?: string;
  children?: ReactNode;
};

export function ImagePreview({
  src,
  previewSrc,
  alt,
  loading = "eager",
  width,
  height,
  className,
  wrapperClassName,
  children,
}: Props) {
  const [open, setOpen] = useState(false);
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const [originalLoaded, setOriginalLoaded] = useState(false);
  const [originalFailed, setOriginalFailed] = useState(false);
  const preview = previewSrc ?? src;
  const attachPreview = useCallback((image: HTMLImageElement | null) => {
    // An SSR image can fail before hydration attaches React's error handler.
    if (image?.complete && image.naturalWidth === 0) setFailedPreview(preview);
  }, [preview]);

  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next);
      if (next) { setOriginalLoaded(false); setOriginalFailed(false); }
    }}>
      <DialogTrigger
        className={cn("rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", wrapperClassName)}
        aria-label={`预览 ${alt}`}
      >
        {children ?? (failedPreview === preview ? (
          <span className={cn("flex items-center justify-center p-2 text-center text-xs text-muted-foreground", className)}>
            预览不可用，点击查看原图
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- Protected uploads must retain the viewer's session.
          <img ref={attachPreview} src={preview} alt={alt} className={className} loading={loading} decoding="async"
            width={width} height={height} onError={() => setFailedPreview(preview)} />
        ))}
      </DialogTrigger>
      <DialogContent className="w-[calc(100%-2rem)] gap-3 p-4 sm:max-w-[min(90vw,1200px)]" showCloseButton={false}>
        <div className="flex min-w-0 items-start justify-between gap-2">
          <DialogTitle className="min-w-0 break-all">{alt}</DialogTitle>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="关闭图片预览" />}>
            <X aria-hidden="true" />
          </DialogClose>
        </div>
        <DialogDescription className="sr-only">查看图片原图</DialogDescription>
        {open && (
          <div className="flex min-h-24 min-w-0 flex-col items-center justify-center gap-2">
            {!originalLoaded && !originalFailed && <p role="status" className="text-sm text-muted-foreground">正在加载原图…</p>}
            {originalFailed ? <p role="status" className="text-sm text-muted-foreground">图片加载失败，请尝试打开原图。</p> : (
              // eslint-disable-next-line @next/next/no-img-element -- Load the authorized original only after opening its dialog.
              <img src={src} alt={alt} decoding="async" className="max-h-[75dvh] max-w-full object-contain"
                onLoad={() => setOriginalLoaded(true)} onError={() => setOriginalFailed(true)} />
            )}
          </div>
        )}
        <a href={src} target="_blank" rel="noreferrer" className="touch-hitbox justify-self-start text-sm text-primary hover:underline">打开原图</a>
      </DialogContent>
    </Dialog>
  );
}
