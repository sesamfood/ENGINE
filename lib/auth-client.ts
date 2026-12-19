import { convexClient } from "@convex-dev/better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";
import {
  organizationAccessControl,
  organizationRoles,
} from "@/lib/auth-permissions";
import { usernameClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  sessionOptions: {
    refetchOnWindowFocus: false,
  },
  plugins: [
    usernameClient(),
    organizationClient({
      ac: organizationAccessControl,
      roles: organizationRoles,
      dynamicAccessControl: { enabled: true },
    }),
    convexClient(),
    oauthProviderClient(),
  ],
});
