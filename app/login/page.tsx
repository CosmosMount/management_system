import { signInFeishu } from "@/lib/auth-actions";
import { APP_NAME, APP_TAGLINE } from "@/lib/branding";
import { brandLogoUrl } from "@/lib/brand-logo";
import { routes } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

function sanitizeCallbackUrl(url?: string): string {
  if (!url || !url.startsWith("/") || url.startsWith("//")) {
    return routes.procurement.root;
  }
  return url;
}

type Props = {
  searchParams: Promise<{ callbackUrl?: string }>;
};

export default async function LoginPage({ searchParams }: Props) {
  const { callbackUrl } = await searchParams;
  const redirectTo = sanitizeCallbackUrl(callbackUrl);
  const logoUrl = await brandLogoUrl();

  return (
    <div className="relative flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="justify-items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoUrl} alt="" className="mb-2 size-16 object-contain" />
          <CardTitle className="text-2xl tracking-tight">{APP_NAME}</CardTitle>
          <CardDescription>{APP_TAGLINE}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-center text-sm text-muted-foreground">
            请使用飞书账号登录
          </p>
          <form
            action={async () => {
              "use server";
              await signInFeishu(redirectTo);
            }}
          >
            <Button type="submit" className="w-full">
              飞书登录
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
