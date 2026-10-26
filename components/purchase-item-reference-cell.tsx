"use client";

import { useId, useState } from "react";
import { AttachmentFileLink } from "@/components/attachment-file-link";
import { Button } from "@/components/ui/button";
import type { PurchaseItemKind } from "@/lib/purchase-item-kind";
import { resolveItemReferenceImagePaths } from "@/lib/purchase-item-images";

type Props = {
  itemKind: PurchaseItemKind;
  purchaseLink: string;
  referenceImagePath: string | null;
  referenceImagePaths: string;
};

export function PurchaseItemReferenceCell({
  purchaseLink,
  referenceImagePath,
  referenceImagePaths,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const moreImagesId = useId();
  const imagePaths = resolveItemReferenceImagePaths(
    referenceImagePaths,
    referenceImagePath,
  );
  if (imagePaths.length > 0) {
    return (
      <div
        className="flex max-w-[280px] flex-col items-start gap-1"
        aria-label={`参考图片（${imagePaths.length} 张）`}
      >
        <AttachmentFileLink filePath={imagePaths[0]} previewClassName="h-16 w-20 rounded-lg border object-contain"
          previewWidth={80} previewHeight={64} />
        {imagePaths.length > 1 && (
          <>
            <Button variant="link" size="xs" className="px-0" aria-expanded={expanded} aria-controls={moreImagesId}
              onClick={() => setExpanded(!expanded)}>
              {expanded ? "收起图片" : `展开其余 ${imagePaths.length - 1} 张`}
            </Button>
            <div id={moreImagesId} className="flex flex-wrap gap-2">
              {expanded && imagePaths.slice(1).map((imagePath) => (
                <AttachmentFileLink key={imagePath} filePath={imagePath}
                  previewClassName="h-16 w-20 rounded-lg border object-contain" previewWidth={80} previewHeight={64} />
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  if (purchaseLink) {
    return (
      <a
        href={purchaseLink}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary hover:underline"
      >
        链接
      </a>
    );
  }

  return <span className="text-muted-foreground">—</span>;
}
