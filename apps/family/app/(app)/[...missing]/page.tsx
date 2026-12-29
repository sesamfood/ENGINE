import { notFound } from "next/navigation";

// Keeps unknown addresses inside SESAM FAMILY.
export default function MissingPage() {
  notFound();
}
