import { redirect } from "next/navigation";

// The Tracker (tasks/notes/shopping/projects tabs) was retired — its task
// machinery (auto-intake tasks + the daily digest email) created clutter and
// is gone. Any old /axiom/tasks link lands on the Dashboard.
export default function TasksRedirect() {
  redirect("/axiom/dashboard");
}
