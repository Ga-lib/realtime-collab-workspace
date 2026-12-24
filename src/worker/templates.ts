import type { Template } from "../shared/templates";
import { buildDocument } from "./doc-content";

/** Page templates. Each is a short outline to fill in, not sample text to delete. */
export function templateDocument(template: Template): Uint8Array {
  switch (template) {
    case "project":
      return buildDocument([
        { heading: "Goal" }, { text: "" },
        { heading: "In scope" }, { bullets: [""] },
        { heading: "Not in scope" }, { bullets: [""] },
        { heading: "Milestones" }, { tasks: [{ text: "" }] },
        { heading: "Open questions" }, { bullets: [""] },
      ]);
    case "meeting":
      return buildDocument([
        { heading: "Agenda" }, { bullets: [""] },
        { heading: "Decisions" }, { bullets: [""] },
        { heading: "Next steps" }, { tasks: [{ text: "" }] },
      ]);
    case "week":
      return buildDocument(
        ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"].flatMap((day) => [{ heading: day }, { tasks: [{ text: "" }] }]),
      );
  }
}
