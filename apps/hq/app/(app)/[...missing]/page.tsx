import { notFound } from "next/navigation";

// Keeps unknown addresses inside SESAM HQ.
export default function MissingPage() {
  notFound();
}
