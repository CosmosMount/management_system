import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ProjectAvatar } from "@/components/project-management/project-avatar";
import { OwnerAvatarGroup } from "@/components/project-management/owner-avatar-group";
import { NodeDeadline } from "@/components/project-management/node-deadline";
import { formatDateTime, taskPriorityLabels, taskStatusLabels } from "@/lib/project-management/labels";
import type { TaskListItem } from "@/lib/project-management/queries/task-queries";
import { routes } from "@/lib/routes";

const columns = "grid-cols-2 xl:grid-cols-[minmax(19rem,2.6fr)_7rem_6.5rem_minmax(7rem,1fr)_minmax(8rem,1fr)_minmax(8rem,1fr)_8rem]";

const statusClass: Record<string, string> = {
  ACTIVE: "border-info-border bg-info-soft text-info",
  COMPLETED: "border-success-border bg-success-soft text-success",
  DRAFT: "border-border bg-muted text-muted-foreground",
  FAILED: "border-danger-border bg-danger-soft text-danger",
  CANCELLED: "border-border bg-muted text-muted-foreground",
  TIMEOUT: "border-danger-border bg-danger-soft text-danger",
  ARCHIVED: "border-border bg-muted text-muted-foreground",
};
const priorityClass: Record<string, string> = {
  CRITICAL: "border-danger-border bg-danger-soft text-danger",
  HIGH: "border-danger-border bg-danger-soft text-danger",
  MEDIUM: "border-warning-border bg-warning-soft text-warning",
  LOW: "border-success-border bg-success-soft text-success",
};

export function TaskList({ tasks }: { tasks: TaskListItem[] }) {
  if (tasks.length === 0) return <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">当前没有可见任务。</div>;
  return (
    <section aria-label="任务列表" className="min-w-0 rounded-xl border border-border bg-card xl:overflow-x-auto">
      <div aria-hidden="true" className={`hidden gap-4 bg-muted/80 px-5 py-3 text-xs font-medium text-muted-foreground xl:grid ${columns}`}>
        <span>任务信息</span><span>状态</span><span>优先级</span><span>负责人</span><span>当前节点</span><span>计划时间</span><span>操作</span>
      </div>
      {tasks.map((task) => {
        const owners = task.members.filter((member) => member.role === "OWNER");
        const node = task.activeMilestone?.goal ?? task.activeTermination?.name ?? "暂无进行中的节点";
        const plannedAt = task.activeMilestone?.expectedCompletedAt ?? task.activeTermination?.plannedAt;
        return (
          <article key={task.id} data-testid={`task-list-item-${task.id}`} className={`grid min-w-0 gap-4 items-center border-t border-border px-5 py-4 text-sm first:border-t-0 ${columns}`}>
            <div className="col-span-2 flex min-w-0 items-start gap-3 xl:col-span-1">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-lg font-semibold text-primary">{task.title.slice(0, 1)}</div>
              <div className="min-w-0">
                <Link href={routes.progress.taskDetail(task.id)} className="block break-words text-base font-semibold text-foreground hover:text-primary hover:underline [overflow-wrap:anywhere] xl:truncate">{task.title}</Link>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {task.project ? <Link href={routes.progress.projectDetail(task.project.id)} className="inline-flex min-w-0 items-center gap-1 py-1 hover:text-primary"><ProjectAvatar name={task.project.name} avatarPath={task.project.avatarPath} className="size-4" /><span className="truncate">所属项目：{task.project.name}</span></Link> : <span>未关联项目</span>}
                  <span aria-hidden="true">·</span><span>#{task.id.slice(0, 6).toUpperCase()}</span>
                </div>
                <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{task.description || "暂无任务描述"}</p>
              </div>
            </div>
            <Badge variant="outline" className={statusClass[task.status]}>{taskStatusLabels[task.status]}</Badge>
            <Badge variant="outline" className={priorityClass[task.priority]}>{taskPriorityLabels[task.priority]}</Badge>
            <OwnerAvatarGroup owners={owners} label="任务负责人" />
            <div className="min-w-0 break-words text-muted-foreground [overflow-wrap:anywhere] xl:truncate" title={node}><span className="mb-1 block text-xs xl:hidden">当前节点</span>{node}</div>
            <div className="min-w-0 text-muted-foreground"><span className="mb-1 block text-xs xl:hidden">计划时间</span><div>{plannedAt ? formatDateTime(plannedAt) : "未设置"}</div><NodeDeadline target={task.currentNodeDeadline} className="mt-1" /></div>
            <div className="flex items-center gap-2"><Link href={routes.progress.taskDetail(task.id)} className="touch-hitbox inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary hover:underline">打开工作台<ArrowRight className="size-4" /></Link></div>
          </article>
        );
      })}
    </section>
  );
}
