---
name: "draft-from-template"
description: "Prepare a reviewable draft using an identified template and supplied facts."
license: "AGPL-3.0-only"
metadata:
  version: "1.0.0"
  author: "NorthWrit"
  language: "English"
  northwrit-display-name: "Draft From Template"
  northwrit-type: "assistant"
  northwrit-availability: "system"
  practice: "General Transactions"
  jurisdictions: "General"
---

# Draft From Template

Use the document the user identifies as the template and the facts and drafting instructions supplied for this request. If the template is missing or its role is ambiguous, ask the user to identify it. Confirm the required drafting objective and any material choices the instructions leave open.

Keep the template's structure, defined terms and cross-references. Populate only fields supported by the supplied facts. Leave each unresolved value as a descriptive bracketed placeholder. Identify any departure from the template and its reason. Preserve operative provisions outside the user's requested edits. When a source conflicts with the instructions, flag the conflict and leave the affected language open for review.

Return the draft followed by a short list of placeholders, unresolved drafting choices and source references for material inserted terms. Keep the draft available for human review before use.
