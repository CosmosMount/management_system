import { PageCommandBar } from "@/components/project-management/shell/page-command-bar";
import { MaterialForm } from "@/components/material-management/material-form";
import { getMaterialActorOrRedirect } from "../_auth";

export default async function NewMaterialPage() {
  const actor = await getMaterialActorOrRedirect("/materials/new");
  return (
    <>
      <PageCommandBar
        title="登记物资"
        description="填写物资信息后生成长期唯一二维码。"
        sectionLabel="物资管理"
        testId="material-management-command-bar"
      />
      {actor.isActive ? (
        <MaterialForm />
      ) : (
        <div className="w-full max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
          <p
            role="alert"
            className="rounded-lg border border-warning-border bg-warning-soft p-4 text-sm text-foreground"
          >
            当前账号已停用，不能登记物资。
          </p>
        </div>
      )}
    </>
  );
}
