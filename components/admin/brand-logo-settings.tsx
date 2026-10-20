"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { restoreDefaultBrandLogo, updateBrandLogo } from "@/app/actions/brandLogo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { BRAND_LOGO_ACCEPT, BRAND_LOGO_MAX_BYTES } from "@/lib/branding";

export function BrandLogoSettings({
  logoUrl,
  custom,
}: {
  logoUrl: string;
  custom: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<string | null>(null);

  function run(action: () => Promise<void>, success: string) {
    startTransition(async () => {
      try {
        await action();
        toast.success(success);
        setPreview(null);
        if (inputRef.current) inputRef.current.value = "";
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "操作失败");
      }
    });
  }

  function upload() {
    const file = inputRef.current?.files?.[0];
    if (!file) {
      toast.error("请选择图标图片");
      return;
    }
    if (file.size > BRAND_LOGO_MAX_BYTES) {
      toast.error("图标不能超过 2MB");
      return;
    }
    const formData = new FormData();
    formData.set("logo", file);
    run(() => updateBrandLogo(formData), "系统图标已更新");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>系统图标</CardTitle>
        <CardDescription>
          显示在顶部导航、登录页和浏览器标签页。支持 PNG、JPG、WebP，不超过 2MB，建议使用透明背景的正方形图片。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={preview ?? logoUrl}
          alt="当前系统图标"
          className="size-20 shrink-0 rounded-xl border bg-card object-contain p-2"
        />
        <div className="flex min-w-0 flex-col gap-2">
          <label htmlFor="brand-logo-file" className="text-sm font-medium">
            {custom ? "当前为自定义图标" : "当前为默认图标"}
          </label>
          <input
            id="brand-logo-file"
            ref={inputRef}
            type="file"
            accept={BRAND_LOGO_ACCEPT}
            className="max-w-full text-sm file:mr-3 file:h-9 file:rounded-lg file:border file:border-input file:bg-card file:px-3 file:text-sm"
            onChange={(event) => {
              const file = event.target.files?.[0];
              setPreview(file ? URL.createObjectURL(file) : null);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={upload} disabled={pending || !preview}>
              <ImageUp aria-hidden="true" />
              上传并应用
            </Button>
            {custom && (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => run(restoreDefaultBrandLogo, "已恢复默认图标")}
              >
                <RotateCcw aria-hidden="true" />
                恢复默认
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
