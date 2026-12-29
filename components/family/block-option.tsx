"use client";

import {
  CarrotIcon,
  CircleHelpIcon,
  DumbbellIcon,
  HeartIcon,
  ImageIcon,
  LinkIcon,
  ListChecksIcon,
  MessagesSquareIcon,
  TextIcon,
  VideoIcon,
  type LucideIcon,
} from "lucide-react";
import type { Block, BlockType } from "@/components/family/module-block-fields";

export const blockInfo: Record<Block["type"], { label: string; help: string; icon: LucideIcon }> = {
  ingredient: { label: "Ingrediens", help: "Fra produktet", icon: CarrotIcon },
  text: { label: "Tekst", help: "Et kort afsnit", icon: TextIcon },
  why: { label: "Why", help: "Hvorfor det er vigtigt", icon: HeartIcon },
  image: { label: "Billede", help: "Vis, hvordan det ser ud", icon: ImageIcon },
  video: { label: "Video", help: "Vis, hvordan man gør", icon: VideoIcon },
  link: { label: "Link", help: "Til en fil eller en side", icon: LinkIcon },
  quiz: { label: "Quiz", help: "Svar med det samme", icon: CircleHelpIcon },
  checklist: { label: "Tjekliste", help: "Punkter, I gennemgår", icon: ListChecksIcon },
  questions: { label: "Spørgsmål", help: "Noget, I taler om", icon: MessagesSquareIcon },
  exercise: { label: "Øvelse", help: "Skal bestås på vagten", icon: DumbbellIcon },
};

/** A choice of what to add. */
export function BlockOption({
  type,
  disabled,
  onClick,
}: {
  type: BlockType;
  disabled?: boolean;
  onClick: () => void;
}) {
  const { label, help, icon: Icon } = blockInfo[type];
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-14 min-w-0 items-center gap-3 rounded-lg border bg-card px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50"
    >
      <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{help}</span>
      </span>
    </button>
  );
}
