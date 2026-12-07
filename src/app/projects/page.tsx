import { redirect } from "next/navigation";

// Projects are not a separate concept in HPT; chats are the unit of work.
export default function ProjectsPage() {
  redirect("/chats");
}
