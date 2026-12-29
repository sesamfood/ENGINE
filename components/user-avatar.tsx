"use client";

import dynamic from "next/dynamic";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { StoredAvatar } from "@/lib/family/avatar";

// The drawing code is only needed once a user has an avatar.
const PixelAvatar = dynamic(() =>
  import("@/components/family/avatar").then((module) => module.PixelAvatar),
);

/** Always place it next to the user's name. */
export function UserAvatar({
  avatar,
  imageUrl,
  name,
  large = false,
  className,
}: {
  avatar?: StoredAvatar | null;
  imageUrl?: string | null;
  name: string;
  large?: boolean;
  className?: string;
}) {
  const initials =
    name
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";
  return (
    <Avatar size={large ? "lg" : "default"} className={className}>
      {avatar ? (
        <PixelAvatar config={avatar} className="size-full rounded-full" />
      ) : (
        <>
          {imageUrl ? <AvatarImage src={imageUrl} alt="" /> : null}
          <AvatarFallback>{initials}</AvatarFallback>
        </>
      )}
    </Avatar>
  );
}
