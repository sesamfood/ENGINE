import type { NextRequest } from "next/server";
import { sessionProxy } from "@/lib/session-proxy";

export default function proxy(request: NextRequest) {
  return sessionProxy(request, "/");
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|onnx|txt)).*)",
    "/(api|trpc)(.*)",
  ],
};
