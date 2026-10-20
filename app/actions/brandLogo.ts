"use server";

import { revalidatePath } from "next/cache";
import { requireGlobalSuperAdministrator } from "@/lib/account-authorization";
import { resetBrandLogo, saveBrandLogo } from "@/lib/brand-logo";

export async function updateBrandLogo(formData: FormData) {
  await requireGlobalSuperAdministrator();
  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) {
    throw new Error("请选择图标图片");
  }
  await saveBrandLogo(Buffer.from(await file.arrayBuffer()));
  revalidatePath("/", "layout");
}

export async function restoreDefaultBrandLogo() {
  await requireGlobalSuperAdministrator();
  await resetBrandLogo();
  revalidatePath("/", "layout");
}
