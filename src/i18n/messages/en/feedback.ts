import type { feedbackDe } from "../de/feedback";

export const feedbackEn = {
  "feedback.title": "Feedback",
  "feedback.link": "Feedback",
  "feedback.linkTitle":
    "Send feedback or a feature request – no sign-in needed",
  "feedback.intro":
    "An idea, a wish or a problem? Drop us a short note – no sign-in needed.",
  "feedback.backToPlanner": "Back to the planner",
  "feedback.kindLabel": "What is it about?",
  "feedback.kind.idea": "Idea / feature request",
  "feedback.kind.problem": "Problem",
  "feedback.kind.other": "Other",
  "feedback.message": "Your message",
  "feedback.placeholder.idea":
    "What would make your work easier? What should the planner be able to do?",
  "feedback.placeholder.problem":
    "What did you do, what happened, and what did you expect?",
  "feedback.contact": "Contact for follow-up",
  "feedback.optional": "(optional, e.g. name or email)",
  "feedback.privacy":
    "Only what you enter, the app version and the language are stored – no IP address, no account.",
  "feedback.submit": "Send",
  "feedback.sending": "Sending …",
  "feedback.thanks": "Thank you! Your feedback has arrived.",
  "feedback.another": "Send more feedback",
  "feedback.error.empty": "Please write a message.",
  "feedback.error.tooLong":
    "The message is too long (at most 4000 characters).",
  "feedback.error.contactTooLong":
    "The contact detail is too long (at most 200 characters).",
  "feedback.error.network":
    "The server is unreachable. Please try again later.",
  "feedback.error.unavailable":
    "Feedback is not available in this installation.",
  "feedback.error.rateLimited":
    "Too many messages in a short time. Please try again in {minutes} minutes.",
  "feedback.error.failed": "Sending failed. Please try again.",
  "feedback.inbox.heading": "Feedback",
  "feedback.inbox.empty": "No feedback yet.",
  "feedback.inbox.error": "Feedback could not be loaded.",
  "feedback.inbox.contact": "Contact: {contact}",
  "feedback.inbox.done": "Done – delete",
  "feedback.inbox.deleteFailed": "Deleting failed.",
} as const satisfies Record<keyof typeof feedbackDe, string>;
