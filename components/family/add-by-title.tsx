"use client";

import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

/** Stays open after each title, so a whole stage or course can be sketched in one go. */
export function AddByTitle({
  label,
  placeholder,
  failure,
  onAdd,
}: {
  label: string;
  placeholder: string;
  failure: string;
  onAdd: (title: string) => Promise<unknown>;
}) {
  const { pending, run } = useSave();
  const [title, setTitle] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        void run(() => onAdd(title), { failure }).then((done) => {
          if (done) setTitle("");
          input.current?.focus();
        });
      }}
    >
      <Input
        ref={input}
        aria-label={label}
        placeholder={placeholder}
        value={title}
        maxLength={100}
        readOnly={pending}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Button type="submit" variant="outline" disabled={pending || !title.trim()}>
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <PlusIcon data-icon="inline-start" />
        )}
        Tilføj
      </Button>
    </form>
  );
}
