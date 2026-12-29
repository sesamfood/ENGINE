import { notFound } from "next/navigation";

// Keeps unknown addresses inside SESAM MIND.
export default function MissingPage() {
  notFound();
}
