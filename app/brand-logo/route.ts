import { readBrandLogo } from "@/lib/brand-logo";

/** 登录页与浏览器标签图标也会请求此地址，因此无需登录即可访问。 */
export async function GET(request: Request) {
  const logo = await readBrandLogo();
  const versioned = new URL(request.url).searchParams.has("v");
  return new Response(new Uint8Array(logo.buffer), {
    headers: {
      "Content-Type": logo.mimeType,
      "Content-Length": String(logo.buffer.length),
      "Cache-Control": versioned
        ? "public, max-age=31536000, immutable"
        : "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
