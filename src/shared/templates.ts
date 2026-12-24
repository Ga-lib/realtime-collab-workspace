export const TEMPLATES = ["project", "meeting", "week"] as const;
export type Template = (typeof TEMPLATES)[number];

/** Names and page titles. The server holds the contents, so the client bundle stays small. */
export const TEMPLATE_INFO: Record<Template, { name: string; title: string; hint: string }> = {
  project: { name: "Project plan", title: "Project plan", hint: "Goal, scope, milestones and open questions" },
  meeting: { name: "Meeting notes", title: "Meeting notes", hint: "Agenda, decisions and next steps" },
  week: { name: "Week plan", title: "This week", hint: "A short list for each day" },
};
