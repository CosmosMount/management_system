import { auth } from "@/lib/auth";
import {
  getLiveVersion,
  type LiveVersionScope,
} from "@/lib/live-version";
import { getRequestAccountAuthorizationContextForOpenId } from "@/lib/account-authorization";

export async function getCurrentUserLiveVersion(
  scope: LiveVersionScope,
  resourceId?: string,
  options?: { mine?: boolean },
): Promise<string | undefined> {
  const session = await auth();
  const userOpenId = session?.user?.openId;
  if (!userOpenId) {
    return undefined;
  }

  const authorization = await getRequestAccountAuthorizationContextForOpenId(userOpenId);
  return getLiveVersion({
    scope,
    resourceId,
    userOpenId,
    isSuperAdmin: authorization?.isSuperAdministrator ?? false,
    mine: options?.mine ?? false,
  }, authorization);
}
