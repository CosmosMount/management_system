import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function InitiatorSignatureNotice() {
  return (
    <Card className="border-warning-border bg-warning-soft/80">
      <CardHeader>
        <CardTitle>请先上传电子签名</CardTitle>
        <CardDescription className="text-left">
          发起采购申请前，须先在个人中心上传电子签名。您的签名将自动填入《物品验收及领用清单》领用人处。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/profile" className={buttonVariants()}>
          前往个人中心上传
        </Link>
      </CardContent>
    </Card>
  );
}
